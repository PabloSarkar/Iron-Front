import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { audio } from '../../audio/AudioManager';

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'ghost' | 'danger' | 'menu';
  children: ReactNode;
}

export function Button({ variant = 'primary', className = '', onClick, onMouseEnter, children, ...rest }: Props) {
  return (
    <button
      className={`btn btn-${variant} ${className}`}
      onMouseEnter={(e) => {
        if (!rest.disabled) audio.play('hover');
        onMouseEnter?.(e);
      }}
      onClick={(e) => {
        audio.play('click');
        onClick?.(e);
      }}
      {...rest}
    >
      {children}
    </button>
  );
}
