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
        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-zinc-950 dark:bg-white px-3.5 text-xs font-semibold text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-zinc-200 active:scale-[0.98] transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>{compact ? 'Install' : 'Install App'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-zinc-950/55 backdrop-blur-xs sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Install ShiftDesk App"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGuide(false);
          }}
        >
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border-t sm:border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#12141C] px-5 pt-3 pb-6 sm:p-6 shadow-2xl pb-safe">
            {/* Mobile drag handle */}
            <div className="sm:hidden mx-auto mb-4 h-1 w-10 rounded-full bg-zinc-300 dark:bg-zinc-700" />

            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400 text-xs font-medium">
                  <Smartphone className="h-3.5 w-3.5" />
                  <span>Install ShiftDesk</span>
                </div>
                <h3 className="mt-1 text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                  Add to Home Screen
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isInIframe && (
              <div className="mt-4 rounded-xl bg-amber-50/90 dark:bg-amber-500/[0.08] p-3.5 text-xs text-amber-950 dark:text-amber-200 space-y-2.5">
                <p className="leading-relaxed">
                  Open this link directly in Safari (iPhone) or Chrome (Android / Desktop) to install ShiftDesk as a standalone app.
                </p>
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-zinc-950 dark:bg-white px-3 py-1.5 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 transition-opacity cursor-pointer"
                >
                  {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedUrl ? 'Link Copied' : 'Copy App Link'}</span>
                </button>
              </div>
            )}

            {/* Platform Segmented Tabs */}
            <div className="mt-4 grid grid-cols-3 gap-1 rounded-xl bg-zinc-100 dark:bg-white/[0.05] p-1">
              {(
                [
                  ['ios', 'iPhone'],
                  ['android', 'Android'],
                  ['desktop', 'Desktop'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelectedTab(key)}
                  className={`min-h-[36px] rounded-lg px-2 py-1.5 text-xs font-medium transition-all duration-150 whitespace-nowrap cursor-pointer ${
                    selectedTab === key
                      ? 'bg-white dark:bg-[#1E212E] text-zinc-950 dark:text-zinc-50 shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {selectedTab === 'ios' && (
              <ol className="mt-4 space-y-2.5 text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
                <li>
                  1. Open the app URL in <strong className="font-semibold text-zinc-950 dark:text-zinc-50">Safari</strong>.
                </li>
                <li>
                  2. Tap the <strong className="font-semibold text-zinc-950 dark:text-zinc-50">Share</strong> button in the bottom bar.
                </li>
                <li>
                  3. Tap <strong className="font-semibold text-zinc-950 dark:text-zinc-50">Add to Home Screen</strong>, then <strong className="font-semibold text-zinc-950 dark:text-zinc-50">Add</strong>.
                </li>
              </ol>
            )}

            {selectedTab === 'android' && (
              <ol className="mt-4 space-y-2.5 text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
                <li>
                  1. Open the app URL in <strong className="font-semibold text-zinc-950 dark:text-zinc-50">Chrome</strong>.
                </li>
                <li>
                  2. Tap the <strong className="font-semibold text-zinc-950 dark:text-zinc-50">Install</strong> button or the <strong className="font-semibold text-zinc-950 dark:text-zinc-50">⋮ Menu</strong>.
                </li>
                <li>
                  3. Tap <strong className="font-semibold text-zinc-950 dark:text-zinc-50">Install app</strong> and confirm.
                </li>
              </ol>
            )}

            {selectedTab === 'desktop' && (
              <ol className="mt-4 space-y-2.5 text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
                <li>
                  1. Open the app URL in <strong className="font-semibold text-zinc-950 dark:text-zinc-50">Chrome</strong> or <strong className="font-semibold text-zinc-950 dark:text-zinc-50">Edge</strong>.
                </li>
                <li>
                  2. Click the <strong className="font-semibold text-zinc-950 dark:text-zinc-50">Install</strong> icon in the address bar.
                </li>
                <li>
                  3. Confirm to launch ShiftDesk as a standalone window.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 min-h-[44px] w-full rounded-xl bg-zinc-950 dark:bg-white py-2.5 text-sm font-semibold text-white dark:text-zinc-950 hover:opacity-90 active:scale-[0.99] transition-all duration-150 cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
};
