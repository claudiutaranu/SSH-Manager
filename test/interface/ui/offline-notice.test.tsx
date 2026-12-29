import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import { OfflineNotice } from '@renderer/ui/offline-notice.js';
import { installDesktop } from '../support/fake-desktop.js';
import { show } from '../support/show.js';

it('says that there is no network, also when the browser believes there is one', () => {
  const desktop = installDesktop();
  show(<OfflineNotice />);
  expect(navigator.onLine).toBe(true);
  expect(screen.queryByText('No internet')).toBeNull();

  desktop.emit('network:status', { hasNetwork: false });
  expect(screen.getByText('No internet')).toBeDefined();

  desktop.emit('network:status', { hasNetwork: true });
  expect(screen.queryByText('No internet')).toBeNull();
});
