import React from "react";

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error?.message || "An unexpected display error occurred.",
    };
  }

  componentDidCatch(_error, _info) {
    // Keep console clean on user devices while preserving recovery UI.
  }

  handleReload = () => {
    try {
      window.location.reload();
    } catch {
      this.setState({ hasError: false, message: "" });
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#FAFAFA] px-4 py-10 text-[#18181B] dark:bg-black dark:text-white">
        <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 text-center shadow-sm dark:border-white/10 dark:bg-[#060913]">
          <h1 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-white">
            Something went wrong
          </h1>
          <p className="mt-2 text-sm text-zinc-600 dark:text-gray-300">
            The page hit an unexpected error. Reloading usually fixes it right away.
          </p>
          {this.state.message && (
            <p className="mt-3 break-words rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-[11px] text-zinc-600 dark:border-white/10 dark:bg-black/60 dark:text-gray-400">
              {this.state.message}
            </p>
          )}
          <button
            type="button"
            onClick={this.handleReload}
            className="mt-5 inline-flex h-10 items-center justify-center rounded-md bg-zinc-900 px-5 text-sm font-medium text-white transition hover:bg-zinc-800 dark:bg-white dark:text-gray-900 dark:hover:bg-gray-100"
          >
            Reload page
          </button>
        </div>
      </div>
    );
  }
}
