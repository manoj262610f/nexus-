import { AlertTriangle, Home, RefreshCw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey: string;
  onReturnHome: () => void;
  onResetError?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected rendering error occurred.',
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('NEXUS UI ErrorBoundary caught error:', error, info.componentStack);
  }

  public componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-xl border border-rose-500/40 bg-[#0B1220] p-8 max-w-xl mx-auto my-8 space-y-4 text-xs">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <span className="font-mono text-rose-400 uppercase tracking-wider">VIEW RENDERING ERROR</span>
              <h2 className="text-base font-semibold text-white">This module encountered an unexpected error</h2>
              <p className="text-slate-300 leading-relaxed break-words">{this.state.errorMessage}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => {
                this.props.onResetError?.();
                this.setState({ hasError: false, errorMessage: '' });
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 bg-[#070B14] hover:bg-slate-800 text-slate-200"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry View</span>
            </button>
            <button
              type="button"
              onClick={() => {
                this.props.onResetError?.();
                this.setState({ hasError: false, errorMessage: '' });
                this.props.onReturnHome();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
            >
              <Home className="w-3.5 h-3.5" />
              <span>Return to Command Center</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
