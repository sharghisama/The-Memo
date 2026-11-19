import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { formatFirebaseUserMessage } from '../firebase/errors';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: formatFirebaseUserMessage(error),
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Application ErrorBoundary caught an error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          className="min-h-screen bg-slate-100 flex items-center justify-center p-6 font-vazirmatn"
        >
          <div className="max-w-md w-full rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4 text-right">
            <div className="flex items-center gap-3 text-red-700">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h2 className="text-base font-bold text-slate-900">
                خطایی در اجرای برنامه رخ داد
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-slate-600">{this.state.message}</p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              بازگشت به برنامه
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
