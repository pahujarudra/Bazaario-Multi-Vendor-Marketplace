import { useState, type ReactNode } from 'react';
import { CURRENCY, LOCALE } from '../api';
import type { OrderStatus, VendorStatus } from '../types';

export function Loader({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="loader" role="status">
      <span className="spinner" />
      <span>{label}…</span>
    </div>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="notice error" role="alert">
      <span>{message}</span>
      {onRetry && (
        <button type="button" className="btn btn-small" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'success' | 'warn' }) {
  return <div className={`notice ${tone}`}>{children}</div>;
}

const statusTone: Record<string, string> = {
  active: 'green',
  approved: 'green',
  paid: 'green',
  delivered: 'green',
  pending: 'amber',
  draft: 'amber',
  shipped: 'blue',
  suspended: 'red',
  cancelled: 'red',
  archived: 'gray',
};

export function Badge({ value }: { value: string | OrderStatus | VendorStatus }) {
  return <span className={`badge ${statusTone[value] ?? 'gray'}`}>{value}</span>;
}

export function ProductImage({ src, alt, className = '' }: { src: string; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className={`img-fallback ${className}`} aria-label={alt} role="img">
        <span>{alt.charAt(0).toUpperCase()}</span>
      </div>
    );
  }
  return <img className={className} src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />;
}

export function Money({ cents }: { cents: number }) {
  return <>{new Intl.NumberFormat(LOCALE, { style: 'currency', currency: CURRENCY }).format(cents / 100)}</>;
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-mark">◇</div>
      <h3>{title}</h3>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}
