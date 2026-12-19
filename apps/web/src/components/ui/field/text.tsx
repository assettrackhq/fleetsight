import type { ComponentProps, InputHTMLAttributes, ReactNode } from 'react';
import { Search } from '@/components/icons';
import { cn } from '@/lib/cn';
import { base } from './shared.js';

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(base, className)}
      data-autofocus={props.autoFocus ? '' : undefined}
      {...props}
    />
  );
}

export function SearchField({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input className="pl-8" {...props} />
    </div>
  );
}

export function Label({
  children,
  className,
  htmlFor,
}: {
  children: ReactNode;
  className?: string;
  htmlFor?: string;
}) {
  const style = cn('text-label leading-4 font-medium text-muted-foreground', className);
  /// With nothing to name this is a caption, not a label: a bare `<label>` promises a screen reader
  /// an association that is not there.
  return htmlFor ? (
    <label htmlFor={htmlFor} className={style}>
      {children}
    </label>
  ) : (
    <span className={style}>{children}</span>
  );
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={cn(base, 'h-auto min-h-20 py-2 leading-5', className)} {...props} />;
}
