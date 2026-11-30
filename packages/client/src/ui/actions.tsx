import { createContext, useContext, type ButtonHTMLAttributes, type ReactNode } from 'react';

const ActionsContext = createContext(true);

// The app turns actions off while the server is stopped; every button below that writes reads this.
export function ActionsGate({ enabled, children }: { readonly enabled: boolean; readonly children: ReactNode }) {
  return <ActionsContext value={enabled}>{children}</ActionsContext>;
}

export function useActionsEnabled(): boolean {
  return useContext(ActionsContext);
}

export interface ActionButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  readonly tone?: 'plain' | 'primary' | 'danger';
}

// A button that writes: disabled while actions are off.
export function ActionButton({ tone = 'plain', disabled = false, className, ...rest }: ActionButtonProps) {
  const enabled = useActionsEnabled();
  const classes = [tone === 'plain' ? '' : `weighty${tone === 'danger' ? ' danger' : ''}`, className ?? ''].filter((name) => name !== '').join(' ');
  return <button type="button" {...rest} className={classes === '' ? undefined : classes} disabled={disabled || !enabled} />;
}

export interface WeightyButtonProps extends Omit<ActionButtonProps, 'children'> {
  readonly count: number;
  // "Accept" gives "Accept 23"; a function words it itself ("Submit 57 answers").
  readonly label: string | ((count: number) => string);
}

// A weighty action always carries its count, and a count of zero disables it.
export function WeightyButton({ count, label, tone = 'primary', disabled = false, ...rest }: WeightyButtonProps) {
  const text = typeof label === 'function' ? label(count) : `${label} ${String(count)}`;
  return (
    <ActionButton {...rest} tone={tone} disabled={disabled || count === 0}>
      {text}
    </ActionButton>
  );
}
