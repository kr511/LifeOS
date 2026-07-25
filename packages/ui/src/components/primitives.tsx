import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { cn } from '../lib/cn.js';

/**
 * Base primitives, shadcn/ui conventions: a `cva` variant table, `asChild`
 * where composition helps, and forwarded refs throughout so focus management
 * works.
 */

/* -------------------------------------------------------------------------- */
/* Button                                                                      */
/* -------------------------------------------------------------------------- */

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring)] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary:
          'bg-[var(--color-primary)] text-[var(--color-primary-foreground)] hover:brightness-110 active:brightness-95',
        secondary:
          'bg-[var(--color-muted)] text-[var(--color-foreground)] hover:bg-[var(--color-accent)]',
        outline: 'border border-[var(--color-border)] bg-transparent hover:bg-[var(--color-muted)]',
        ghost: 'bg-transparent hover:bg-[var(--color-muted)]',
        danger:
          'bg-[var(--color-danger)] text-[var(--color-danger-foreground)] hover:brightness-110',
        glass: 'glass hover:brightness-105',
        link: 'text-[var(--color-primary)] underline-offset-4 hover:underline',
      },
      size: {
        sm: 'h-8 px-3 text-xs',
        md: 'h-9 px-4',
        lg: 'h-11 px-6 text-base',
        icon: 'size-9',
        'icon-sm': 'size-8',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type, ...props }, ref) => {
    const Component = asChild ? Slot : 'button';
    return (
      <Component
        ref={ref}
        // Buttons inside forms default to "submit"; that is almost never what
        // an action button wants.
        type={asChild ? undefined : (type ?? 'button')}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';

/* -------------------------------------------------------------------------- */
/* Card / GlassPanel                                                           */
/* -------------------------------------------------------------------------- */

export interface GlassPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  intensity?: 'subtle' | 'default' | 'strong';
  asChild?: boolean;
}

export const GlassPanel = React.forwardRef<HTMLDivElement, GlassPanelProps>(
  ({ className, intensity = 'default', asChild = false, ...props }, ref) => {
    const Component = asChild ? Slot : 'div';
    return (
      <Component
        ref={ref}
        className={cn(
          'glass rounded-2xl',
          intensity === 'subtle' && 'glass-subtle',
          intensity === 'strong' && 'glass-strong',
          className,
        )}
        {...props}
      />
    );
  },
);
GlassPanel.displayName = 'GlassPanel';

export const Card = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('glass rounded-2xl p-4', className)} {...props} />
  ),
);
Card.displayName = 'Card';

export const CardHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('mb-3 flex items-start justify-between gap-3', className)} {...props} />
);

export const CardTitle = ({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) => (
  <h3 className={cn('text-sm font-semibold tracking-tight', className)} {...props} />
);

export const CardDescription = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) => (
  <p className={cn('text-xs text-[var(--color-muted-foreground)]', className)} {...props} />
);

export const CardContent = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('text-sm', className)} {...props} />
);

/* -------------------------------------------------------------------------- */
/* Badge                                                                       */
/* -------------------------------------------------------------------------- */

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-tight',
  {
    variants: {
      tone: {
        neutral:
          'border-[var(--color-border)] bg-[var(--color-muted)] text-[var(--color-muted-foreground)]',
        primary:
          'border-transparent bg-[var(--color-accent)] text-[var(--color-accent-foreground)]',
        success:
          'border-transparent bg-[color-mix(in_oklch,var(--color-success)_18%,transparent)] text-[var(--color-success)]',
        warning:
          'border-transparent bg-[color-mix(in_oklch,var(--color-warning)_20%,transparent)] text-[var(--color-warning)]',
        danger:
          'border-transparent bg-[color-mix(in_oklch,var(--color-danger)_16%,transparent)] text-[var(--color-danger)]',
        outline: 'border-[var(--color-border)] bg-transparent text-[var(--color-muted-foreground)]',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

/* -------------------------------------------------------------------------- */
/* Input / Textarea / Label                                                    */
/* -------------------------------------------------------------------------- */

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'h-9 w-full rounded-xl border border-[var(--color-input)] bg-[var(--color-card)] px-3 text-sm shadow-xs transition-colors placeholder:text-[var(--color-muted-foreground)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-ring)] disabled:cursor-not-allowed disabled:opacity-60',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      'min-h-20 w-full rounded-xl border border-[var(--color-input)] bg-[var(--color-card)] px-3 py-2 text-sm shadow-xs transition-colors placeholder:text-[var(--color-muted-foreground)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-ring)] disabled:cursor-not-allowed disabled:opacity-60',
      className,
    )}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

export const Label = React.forwardRef<
  HTMLLabelElement,
  React.LabelHTMLAttributes<HTMLLabelElement>
>(({ className, ...props }, ref) => (
  <label
    ref={ref}
    className={cn('text-xs font-medium text-[var(--color-muted-foreground)]', className)}
    {...props}
  />
));
Label.displayName = 'Label';

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      'h-9 w-full rounded-xl border border-[var(--color-input)] bg-[var(--color-card)] px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-ring)]',
      className,
    )}
    {...props}
  />
));
Select.displayName = 'Select';

/* -------------------------------------------------------------------------- */
/* Layout helpers                                                              */
/* -------------------------------------------------------------------------- */

export function Separator({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      role="separator"
      className={cn('h-px w-full bg-[var(--color-border)]', className)}
      {...props}
    />
  );
}

export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('animate-pulse rounded-lg bg-[var(--color-muted)]', className)}
      aria-hidden="true"
      {...props}
    />
  );
}

export interface ProgressProps extends React.HTMLAttributes<HTMLDivElement> {
  value: number;
  max?: number;
  tone?: 'primary' | 'success' | 'warning' | 'danger';
  label?: string;
}

export function Progress({
  value,
  max = 100,
  tone = 'primary',
  label,
  className,
  ...props
}: ProgressProps) {
  const percent = max === 0 ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
  const color = {
    primary: 'var(--color-primary)',
    success: 'var(--color-success)',
    warning: 'var(--color-warning)',
    danger: 'var(--color-danger)',
  }[tone];

  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(percent)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-[var(--color-muted)]', className)}
      {...props}
    >
      <div
        className="h-full rounded-full transition-[width] duration-500"
        style={{ width: `${percent}%`, backgroundColor: color }}
      />
    </div>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded-md border border-[var(--color-border)] bg-[var(--color-muted)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--color-muted-foreground)]">
      {children}
    </kbd>
  );
}

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center gap-2 px-4 py-8 text-center', className)}>
      {icon ? <div className="text-[var(--color-muted-foreground)]">{icon}</div> : null}
      <p className="text-sm font-medium">{title}</p>
      {description ? (
        <p className="max-w-sm text-xs text-[var(--color-muted-foreground)]">{description}</p>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export interface StatProps {
  label: string;
  value: React.ReactNode;
  unit?: string;
  hint?: string;
  trend?: { direction: 'up' | 'down' | 'flat' | 'unknown'; label: string } | null;
  className?: string;
}

export function Stat({ label, value, unit, hint, trend, className }: StatProps) {
  const trendColor =
    trend?.direction === 'up'
      ? 'text-[var(--color-success)]'
      : trend?.direction === 'down'
        ? 'text-[var(--color-danger)]'
        : 'text-[var(--color-muted-foreground)]';

  return (
    <div className={cn('flex flex-col gap-0.5', className)}>
      <span className="text-xs text-[var(--color-muted-foreground)]">{label}</span>
      <span className="flex items-baseline gap-1">
        <span className="text-xl font-semibold tabular-nums tracking-tight">{value}</span>
        {unit ? <span className="text-xs text-[var(--color-muted-foreground)]">{unit}</span> : null}
      </span>
      {trend ? <span className={cn('text-[11px]', trendColor)}>{trend.label}</span> : null}
      {hint ? (
        <span className="text-[11px] text-[var(--color-muted-foreground)]">{hint}</span>
      ) : null}
    </div>
  );
}

export interface StatusDotProps {
  tone: 'success' | 'warning' | 'danger' | 'neutral' | 'info';
  pulse?: boolean;
  label?: string;
}

export function StatusDot({ tone, pulse = false, label }: StatusDotProps) {
  const color = {
    success: 'var(--color-success)',
    warning: 'var(--color-warning)',
    danger: 'var(--color-danger)',
    info: 'var(--color-info)',
    neutral: 'var(--color-muted-foreground)',
  }[tone];

  return (
    <span
      className={cn('inline-block size-2 shrink-0 rounded-full', pulse && 'animate-pulse')}
      style={{ backgroundColor: color }}
      role={label ? 'img' : 'presentation'}
      aria-label={label}
    />
  );
}
