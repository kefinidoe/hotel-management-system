"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import clsx from "clsx";

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}

export default function ModalShell({
  title,
  onClose,
  children,
  maxWidth = "max-w-xl",
}: ModalShellProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleEsc);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", handleEsc);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  if (!mounted) return null;

  return createPortal(
    <div className="modal-portal-root fixed inset-0 z-[100] overflow-y-auto">
      <div
        onClick={onClose}
        className="modal-portal-backdrop fixed inset-0 bg-navy-900/45 backdrop-blur-sm"
      />
      <div className="flex min-h-full items-center justify-center p-4 sm:p-6">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className={clsx(
            "modal-portal-card relative z-10 w-full bg-white rounded-3xl shadow-2xl border border-border/60 overflow-hidden flex flex-col max-h-[88vh]",
            maxWidth
          )}
        >
          <div className="modal-portal-header flex items-center justify-between px-6 py-5 border-b border-border/60 bg-bg/40 shrink-0">
            <h2 className="text-xl font-bold text-navy-800">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-2 rounded-xl hover:bg-navy-50 text-text-muted hover:text-navy-500 transition-colors"
            >
              <X size={20} />
            </button>
          </div>
          <div className="modal-portal-body flex-1 overflow-y-auto p-6 sm:p-8">
            {children}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
