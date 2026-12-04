import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_NAV_ITEMS,
  AUXILIARY_NAV_ITEMS,
  NAVIGATION_SECTIONS,
  SIDEBAR_NAV_ITEMS,
  getNavItemById,
  getPathForTab,
  normalizeRoutePath,
  resolveRouteFromPath,
} from '../src/config/navigation';

test('NEXUS AI Navigation Config exposes exact 5-section sidebar, unique routes, and accurate 404 resolution', async (t) => {
  await t.test('1. Exact 5 sidebar section headings and 21 unique navigation entries', () => {
    assert.deepEqual(
      NAVIGATION_SECTIONS.map((s) => s.label),
      [
        'OPERATIONS OVERVIEW',
        'LAB & TRIAGE',
        'AI INTELLIGENCE',
        'RECOVERY & GOVERNANCE',
        'INSIGHTS & INTEGRATION',
      ]
    );

    const expectedBySection: Record<string, string[]> = {
      'OPERATIONS OVERVIEW': [
        'Command Center',
        'Live Operations',
        'QBite Infrastructure',
        'Service Dependency Map',
      ],
      'LAB & TRIAGE': [
        'Incident Inbox',
        'AI Triage Center',
        'Incident Injection Lab',
        'Incident Explorer',
      ],
      'AI INTELLIGENCE': [
        'AI Investigation',
        'Root-Cause Intelligence',
        'NEXUS AI Copilot',
      ],
      'RECOVERY & GOVERNANCE': [
        'Runbook Library',
        'Runbook Execution',
        'Approval Center',
        'IT Tickets',
        'Audit & Timeline',
      ],
      'INSIGHTS & INTEGRATION': [
        'Demo Scorecard',
        'Intelligence Analytics',
        'Incident History',
        'QBite Integration',
        'Simulation Settings',
      ],
    };

    for (const sec of NAVIGATION_SECTIONS) {
      assert.deepEqual(
        sec.items.map((item) => item.label),
        expectedBySection[sec.label],
        `Mismatch in section ${sec.label}`
      );
    }

    assert.equal(SIDEBAR_NAV_ITEMS.length, 21);
    assert.equal(AUXILIARY_NAV_ITEMS.length, 2);

    // Ensure no stray 'SIM' or '2 IT Tickets' labels exist
    for (const item of ALL_NAV_ITEMS) {
      assert.ok(item.label !== 'SIM');
      assert.ok(!/^2\s+IT Tickets/i.test(item.label));
      assert.equal(item.available, true);
    }
  });

  await t.test('2. Every navigation item has a unique tab id and unique URL path', () => {
    const ids = new Set(ALL_NAV_ITEMS.map((item) => item.id));
    const paths = new Set(ALL_NAV_ITEMS.map((item) => item.path));
    assert.equal(ids.size, ALL_NAV_ITEMS.length);
    assert.equal(paths.size, ALL_NAV_ITEMS.length);

    for (const item of ALL_NAV_ITEMS) {
      assert.equal(getNavItemById(item.id).id, item.id);
      assert.equal(getPathForTab(item.id), item.path);
    }
  });

  await t.test('3. Canonical paths, trailing slashes, legacy aliases, and unknown routes resolve cleanly', () => {
    assert.equal(normalizeRoutePath('/incident-inbox///'), '/incident-inbox');
    assert.equal(normalizeRoutePath('/'), '/');

    for (const item of ALL_NAV_ITEMS) {
      const direct = resolveRouteFromPath(item.path);
      assert.equal(direct.matched, true);
      if (direct.matched) {
        assert.equal(direct.item.id, item.id);
        assert.equal(direct.canonicalRedirect, false);
      }

      for (const alias of item.aliases || []) {
        const aliased = resolveRouteFromPath(alias);
        assert.equal(aliased.matched, true);
        if (aliased.matched) {
          assert.equal(aliased.item.id, item.id);
          assert.equal(aliased.canonicalRedirect, true);
        }
      }
    }

    const unknown = resolveRouteFromPath('/nonexistent-route');
    assert.equal(unknown.matched, false);
    if (!unknown.matched) {
      assert.equal(unknown.pathname, '/nonexistent-route');
    }
  });
});
