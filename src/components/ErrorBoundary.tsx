import React, { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'An unexpected application error occurred.',
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught UI error:', error, errorInfo);
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-black text-white flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-[24px] bg-[#0A0A0B] border border-white/10 p-8 text-center shadow-[0_24px_60px_rgba(0,0,0,0.42)]">
            <h1 className="text-xl font-normal text-white mb-2">Something went wrong</h1>
            <p className="text-sm text-[#9CA3AF] mb-6 break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={this.handleReset}
              className="h-11 px-7 rounded-full bg-[#1989CE] hover:bg-[#1DA1F2] text-[#F4F9FD] text-sm font-medium transition-colors duration-200 cursor-pointer"
            >
              Reload Workspace
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
