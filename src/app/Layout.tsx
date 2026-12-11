import React from 'react';

interface LayoutProps {
  children: React.ReactNode;
  className?: string;
}

export const Layout: React.FC<LayoutProps> = ({ children, className = '' }) => {
  return (
    <div className="bg-[var(--paper)] h-[100dvh] w-full flex flex-col items-center relative overflow-hidden text-[var(--ink)] transition-colors duration-300">
      {/* Content.
          `main` must NOT set a z-index: a positioned element with a numeric z-index
          creates its own stacking context, which traps every `fixed inset-0 z-…`
          overlay rendered by a page inside it. BottomNav is a sibling of `main` in the
          outer context, so those overlays ended up *under* the tab bar. With z-auto,
          `main` stays in the outer context and each overlay's own z-index competes
          directly. The full scale is documented at src/design/tokens.css:726-735 —
          tab bar 40 < backdrop / full-screen overlay 50 < modal 51.

          The 1.0 ambient gradient divs that used to live here are gone: every page
          root paints an opaque background over them, so they were already invisible.
          Focus keeps its own .focus-ambient layers. */}
      <main className={`relative w-full max-w-md mx-auto flex-1 flex flex-col h-full overflow-hidden ${className}`}>
        {children}
      </main>
    </div>
  );
};