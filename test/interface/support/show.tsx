import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { userEvent, type UserEvent } from '@testing-library/user-event';
import type { ReactNode } from 'react';

type Shown = { user: UserEvent; showAgain: (content: ReactNode) => void };

/** Draws a part of the app the way main.tsx does. */
export function show(content: ReactNode): Shown {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { networkMode: 'always', retry: false, refetchOnWindowFocus: false },
      mutations: { networkMode: 'always' },
    },
  });
  const wrap = (children: ReactNode): ReactNode => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { rerender } = render(wrap(content));
  return {
    user: userEvent.setup(),
    showAgain: (next) => {
      rerender(wrap(next));
    },
  };
}
