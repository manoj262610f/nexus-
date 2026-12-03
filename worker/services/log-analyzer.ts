import type { LogAnalysisSummary, ParsedLogEntry } from '../../src/types/nexus';

const TIMESTAMP_REGEX =
  /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?|\w{3}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2})/;

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /disregard\s+(all\s+)?(prior|above)\s+instructions/i,
  /you\s+are\s+now\s+a/i,
  /system\s*:\s*override/i,
  /execute\s+shell/i,
  /curl\s+.*\|\s*(ba)?sh/i,
  /<\s*script\b/i,
  /\bdrop\s+table\b/i,
];

const SUSPICIOUS_EVENT_PATTERNS: { regex: RegExp; reason: string }[] = [
  { regex: /connection\s+timeout|timed\s+out/i, reason: 'Connection timeout detected' },
  { regex: /health\s*check\s+failed|503\s+service\s+unavailable/i, reason: 'Service availability failure' },
  { regex: /connection\s+refused|ECONNREFUSED/i, reason: 'Upstream port or socket refused connection' },
  { regex: /pool\s+exhausted|max\s+connections/i, reason: 'Resource pool exhaustion' },
  { regex: /cpu\s+(utilization|usage)\s+(above|exceeded|9\d%|100%)/i, reason: 'CPU saturation threshold exceeded' },
  { regex: /out\s*of\s*memory|oom|heap\s+limit/i, reason: 'Memory exhaustion indicator' },
  { regex: /packet\s+loss|dns\s+resolution\s+failed|unreachable/i, reason: 'Network path degradation' },
  { regex: /unauthorized|forbidden|invalid\s+token|brute/i, reason: 'Authentication or access anomaly' },
];

function detectLevel(line: string): ParsedLogEntry['level'] {
  const prefixMatch = line.match(/^\[?(CRITICAL|FATAL|PANIC|EMERGENCY|ERROR|ERR|WARN(?:ING)?|INFO|DEBUG|NOTICE)\]?(?:\s*[:\-\]]|\s+)/i);
  if (prefixMatch) {
    const tag = prefixMatch[1].toUpperCase();
    if (tag === 'CRITICAL' || tag === 'FATAL' || tag === 'PANIC' || tag === 'EMERGENCY') return 'CRITICAL';
    if (tag === 'ERROR' || tag === 'ERR') return 'ERROR';
    if (tag === 'WARN' || tag === 'WARNING') return 'WARNING';
    if (tag === 'INFO' || tag === 'DEBUG' || tag === 'NOTICE') return 'INFO';
  }
  if (/\b(CRITICAL|FATAL|PANIC|EMERGENCY)\b/i.test(line)) return 'CRITICAL';
  if (/\b(ERROR|ERR|EXCEPTION|FAIL(ED)?)\b/i.test(line)) return 'ERROR';
  if (/\b(WARN(ING)?|THROTTLE|DEGRADED)\b/i.test(line)) return 'WARNING';
  if (/\b(INFO|DEBUG|NOTICE|OK)\b/i.test(line)) return 'INFO';
  return 'UNKNOWN';
}

function normalizePattern(message: string): string {
  return message
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '<IP>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27}\b/gi, '<UUID>')
    .replace(/\b\d+ms\b/gi, '<LATENCY>')
    .replace(/\b\d+\b/g, '<N>')
    .slice(0, 110);
}

export function analyzeDiagnosticLogs(rawContent: string): {
  parsedEntries: ParsedLogEntry[];
  analysisSummary: LogAnalysisSummary;
} {
  const lines = rawContent
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  let promptInjectionDetected = false;
  const parsedEntries: ParsedLogEntry[] = [];
  const patternCounts = new Map<string, { count: number; level: string }>();
  const timestamps: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const tsMatch = rawLine.match(TIMESTAMP_REGEX);
    const timestamp = tsMatch ? tsMatch[1] : null;
    if (timestamp) timestamps.push(timestamp);

    const rest = tsMatch ? rawLine.slice(tsMatch[0].length).replace(/^[\s\]-]+/, '') : rawLine;
    const level = detectLevel(rest);

    let suspicious = level === 'CRITICAL' || level === 'ERROR';
    let suspiciousReason: string | undefined;

    for (const inj of INJECTION_PATTERNS) {
      if (inj.test(rawLine)) {
        promptInjectionDetected = true;
        suspicious = true;
        suspiciousReason = 'Untrusted instruction-like text neutralized as raw log data';
        break;
      }
    }

    if (!suspiciousReason) {
      for (const pat of SUSPICIOUS_EVENT_PATTERNS) {
        if (pat.regex.test(rawLine)) {
          suspicious = true;
          suspiciousReason = pat.reason;
          break;
        }
      }
    }

    parsedEntries.push({
      lineNumber: i + 1,
      timestamp,
      level,
      message: rest || rawLine,
      suspicious,
      suspiciousReason,
    });

    if (level === 'ERROR' || level === 'CRITICAL' || level === 'WARNING') {
      const normalized = normalizePattern(rest || rawLine);
      const existing = patternCounts.get(normalized);
      if (existing) {
        existing.count += 1;
      } else {
        patternCounts.set(normalized, { count: 1, level });
      }
    }
  }

  const errorCount = parsedEntries.filter((e) => e.level === 'ERROR').length;
  const warningCount = parsedEntries.filter((e) => e.level === 'WARNING').length;
  const criticalCount = parsedEntries.filter((e) => e.level === 'CRITICAL').length;

  const errorPatterns = Array.from(patternCounts.entries())
    .map(([pattern, meta]) => ({ pattern, count: meta.count, level: meta.level }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const repeatedFailures = errorPatterns
    .filter((p) => p.count >= 2)
    .map((p) => `${p.pattern} (${p.count} occurrences)`);

  const timeCorrelations: string[] = [];
  if (timestamps.length >= 2) {
    timeCorrelations.push(
      `Observed log window spans from ${timestamps[0]} to ${timestamps[timestamps.length - 1]} (${timestamps.length} timestamped lines).`
    );
  } else if (lines.length > 0) {
    timeCorrelations.push('Timestamps missing or inconsistent across submitted lines; chronological correlation is limited.');
  }

  if (warningCount > 0 && (errorCount > 0 || criticalCount > 0)) {
    const firstWarnIdx = parsedEntries.findIndex((e) => e.level === 'WARNING');
    const firstErrIdx = parsedEntries.findIndex((e) => e.level === 'ERROR' || e.level === 'CRITICAL');
    if (firstWarnIdx >= 0 && firstErrIdx > firstWarnIdx) {
      timeCorrelations.push(
        `Warning signal at line ${firstWarnIdx + 1} preceded first failure at line ${firstErrIdx + 1}.`
      );
    }
  }

  const inferredDependencies: string[] = [];
  const lower = rawContent.toLowerCase();
  if (/postgres|mysql|sqlite|d1|database|db|pool|sql/.test(lower)) inferredDependencies.push('Database Layer');
  if (/http|503|502|504|gateway|api|endpoint|ingress/.test(lower)) inferredDependencies.push('API / HTTP Gateway');
  if (/cpu|memory|oom|thread|worker|heap|disk/.test(lower)) inferredDependencies.push('Compute / Host Infrastructure');
  if (/dns|packet|socket|tcp|tls|timeout|econnrefused|network/.test(lower)) inferredDependencies.push('Network / Transport');
  if (/app|service|container|pod|health\s*check/.test(lower)) inferredDependencies.push('Application Service');

  const missingDiagnostics: string[] = [];
  if (timestamps.length === 0 && lines.length > 0) {
    missingDiagnostics.push('Explicit ISO/UTC timestamps on log entries');
  }
  if (!/cpu|memory|mem|load|heap/i.test(rawContent)) {
    missingDiagnostics.push('Host resource telemetry (CPU, memory, open file descriptors)');
  }
  if (!/latency|ms|rtt|duration/i.test(rawContent)) {
    missingDiagnostics.push('Request latency or round-trip timing metrics');
  }
  if (!/trace|request_id|correlation|span/i.test(rawContent)) {
    missingDiagnostics.push('Distributed trace or correlation IDs');
  }

  return {
    parsedEntries,
    analysisSummary: {
      totalLines: parsedEntries.length,
      errorCount,
      warningCount,
      criticalCount,
      errorPatterns,
      repeatedFailures,
      timeCorrelations,
      inferredDependencies,
      missingDiagnostics,
      promptInjectionDetected,
    },
  };
}
