import React, { Component, ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from './PageHeader';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  /**
   * Wraps a whole routed page: the fallback then draws its own page header, since the
   * page that crashed would have drawn one, and the header carries the app's tools.
   */
  pageHeader?: boolean;
  /**
   * Clears an active error state when this value changes (e.g. `?tab=` navigation on the
   * same route), without remounting healthy children on every change.
   */
  resetKey?: string;
}

interface State {
  hasError: boolean;
  error?: Error;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: undefined });
    }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[ErrorBoundary]', error, info);
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;

      const body = (
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-warning/15 text-warning-ink">
            <AlertTriangle className="h-6 w-6" aria-hidden="true" />
          </span>
          {/* Under a page header the h1 already says it; don't repeat it. */}
          {!this.props.pageHeader && <h3 className="text-lg font-semibold">Something went wrong</h3>}
          <p className="mt-1 text-sm text-muted-foreground max-w-sm">
            An unexpected error occurred. Please try refreshing the page.
          </p>
          <Button className="mt-4" onClick={() => this.setState({ hasError: false, error: undefined })}>
            Try again
          </Button>
        </div>
      );
      if (!this.props.pageHeader) return body;
      return (
        <div className="space-y-6">
          <PageHeader title="Something went wrong" hideMemberSwitch />
          {body}
        </div>
      );
    }

    return this.props.children;
  }
}
