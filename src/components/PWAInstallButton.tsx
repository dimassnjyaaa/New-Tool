import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, Smartphone, X } from 'lucide-react';
import { type InstallPlatform, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isInIframe, platform, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [selectedTab, setSelectedTab] = useState<InstallPlatform>(platform);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    setSelectedTab(platform);
  }, [platform]);

  if (isInstalled) {
    return null;
  }

  const handleInstallClick = async () => {
    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'accepted') {
        return;
      }
      // If browser suppressed or dismissed prompt, open guided steps so user is never stuck
      setShowGuide(true);
      return;
    }
    setShowGuide(true);
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2200);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleInstallClick}
        className="inline-flex min-h-[38px] md:min-h-[40px] items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>{compact ? 'Install' : 'Install App'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Install ShiftDesk App"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400 text-xs font-semibold">
                  <Smartphone className="h-4 w-4" />
                  <span>Install ShiftDesk (PWA)</span>
                </div>
                <h3 className="mt-1 text-base font-bold text-slate-900 dark:text-slate-100">
                  Add to iPhone, Android, or Desktop
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isInIframe && (
              <div className="mt-4 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs text-amber-900 dark:text-amber-200 space-y-2.5">
                <p className="leading-relaxed">
                  Browsers block app installation inside an embedded preview window. Open the app URL directly in Safari (iPhone) or Chrome (Android / Desktop) to install it on your home screen.
                </p>
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 transition-colors cursor-pointer"
                >
                  {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedUrl ? 'App Link Copied!' : 'Copy App Link'}</span>
                </button>
              </div>
            )}

            {/* Platform Tabs */}
            <div className="mt-4 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 p-1">
              {(
                [
                  ['ios', 'iPhone / iPad'],
                  ['android', 'Android'],
                  ['desktop', 'Desktop'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelectedTab(key)}
                  className={`min-h-[36px] rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    selectedTab === key
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {selectedTab === 'ios' && (
              <ol className="mt-4 space-y-2.5 text-sm text-slate-600 dark:text-slate-300">
                <li>
                  1. Open the app link in <strong className="font-semibold text-slate-900 dark:text-slate-100">Safari</strong> on your iPhone or iPad.
                </li>
                <li>
                  2. Tap the <strong className="font-semibold text-slate-900 dark:text-slate-100">Share</strong> icon at the bottom of Safari.
                </li>
                <li>
                  3. Scroll down, tap <strong className="font-semibold text-slate-900 dark:text-slate-100">Add to Home Screen</strong>, then tap <strong className="font-semibold text-slate-900 dark:text-slate-100">Add</strong>.
                </li>
              </ol>
            )}

            {selectedTab === 'android' && (
              <ol className="mt-4 space-y-2.5 text-sm text-slate-600 dark:text-slate-300">
                <li>
                  1. Open the app link in <strong className="font-semibold text-slate-900 dark:text-slate-100">Google Chrome</strong> on Android.
                </li>
                <li>
                  2. Tap the <strong className="font-semibold text-slate-900 dark:text-slate-100">Install</strong> button or the <strong className="font-semibold text-slate-900 dark:text-slate-100">⋮ Menu</strong> in the top-right corner.
                </li>
                <li>
                  3. Tap <strong className="font-semibold text-slate-900 dark:text-slate-100">Install app</strong> (or <strong className="font-semibold text-slate-900 dark:text-slate-100">Add to Home screen</strong>) and confirm.
                </li>
              </ol>
            )}

            {selectedTab === 'desktop' && (
              <ol className="mt-4 space-y-2.5 text-sm text-slate-600 dark:text-slate-300">
                <li>
                  1. Open the app URL directly in its own tab in <strong className="font-semibold text-slate-900 dark:text-slate-100">Chrome</strong> or <strong className="font-semibold text-slate-900 dark:text-slate-100">Edge</strong>.
                </li>
                <li>
                  2. Click the <strong className="font-semibold text-slate-900 dark:text-slate-100">Install ShiftDesk</strong> icon in the right side of the address bar (or the Install button in the header).
                </li>
                <li>
                  3. Click <strong className="font-semibold text-slate-900 dark:text-slate-100">Install</strong> to launch it as a standalone desktop app.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 min-h-[44px] w-full rounded-xl bg-slate-900 dark:bg-slate-100 py-2.5 text-sm font-semibold text-white dark:text-slate-900 hover:opacity-90 transition-opacity cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
};
