import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:opacity-90 active:opacity-80',
        secondary:
          'bg-secondary text-secondary-foreground border border-border hover:bg-muted active:opacity-90',
        outline:
          'border border-input bg-card text-foreground hover:bg-secondary active:bg-muted',
        ghost: 'text-foreground hover:bg-secondary active:bg-muted',
        destructive:
          'bg-destructive text-destructive-foreground hover:opacity-90 active:opacity-80',
      },
      size: {
        default: 'min-h-11 sm:min-h-9 px-3.5 py-2',
        sm: 'min-h-11 sm:min-h-8 px-2.5 py-1.5 text-xs',
        icon: 'min-h-11 min-w-11 sm:min-h-9 sm:min-w-9 p-2',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type = 'button', ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : type}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';
