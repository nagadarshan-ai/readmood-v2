import React from 'react';
import { BookOpen } from 'lucide-react';
import { Button } from './Button';

interface EmptyStateProps {
  title: string;
  description: string;
  icon?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  icon,
  actionLabel,
  onAction,
  className = '',
}) => {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center p-8 sm:p-12 rounded-[12px] border border-dashed border-[var(--color-line)] bg-[var(--color-card)]/50 ${className}`}
    >
      <div className="w-12 h-12 rounded-full bg-[var(--color-line)]/50 flex items-center justify-center text-[var(--color-ink)] mb-4">
        {icon || <BookOpen className="w-6 h-6" strokeWidth={1.5} />}
      </div>
      <h3 className="font-serif text-lg font-semibold text-[var(--color-ink)] mb-2">
        {title}
      </h3>
      <p className="text-sm text-[var(--color-muted)] max-w-md leading-relaxed mb-6">
        {description}
      </p>
      {actionLabel && onAction && (
        <Button variant="secondary" size="md" onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  );
};
