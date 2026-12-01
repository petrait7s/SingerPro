import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";

/** Right-hand detail panel (Fluent-style). Escape or the backdrop closes it. */
export function SlideOver({
  title,
  subtitle,
  badge,
  onClose,
  actions,
  children,
  width = 680,
}: {
  title: string;
  subtitle?: ReactNode;
  badge?: ReactNode;
  onClose: () => void;
  actions?: ReactNode;
  children: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-navy/30 sp-fade" onMouseDown={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
        style={{ width }}
        className="sp-slide flex h-full max-w-full flex-col bg-pearl shadow-[-12px_0_40px_rgb(15_23_42/0.18)]"
      >
        <header className="border-b border-line bg-surface px-6 pt-5 pb-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-[18px] font-bold text-navy">{title}</h2>
                {badge}
              </div>
              {subtitle && <div className="mt-0.5 text-[12px] text-ink-2">{subtitle}</div>}
            </div>
            <button
              onClick={onClose}
              aria-label="Close panel"
              className="rounded-lg p-1.5 text-ink-2 transition-colors hover:bg-slate-100 hover:text-navy"
            >
              <X size={18} />
            </button>
          </div>
          {actions && <div className="mt-4 flex flex-wrap gap-2">{actions}</div>}
        </header>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
      </aside>
    </div>
  );
}
