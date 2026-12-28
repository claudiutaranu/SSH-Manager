import { Braces, Table2 } from 'lucide-react';
import type { ReactNode } from 'react';

import { Switch } from '../../ui/switch.js';
import { useDocumentLayout } from './use-document-layout.js';

const LAYOUTS = [
  { value: 'json', label: 'JSON', icon: Braces },
  { value: 'table', label: 'Table', icon: Table2 },
] as const;

export function LayoutSwitch(): ReactNode {
  const { layout, setLayout } = useDocumentLayout();
  return <Switch label="Show documents as" options={LAYOUTS} value={layout} onChange={setLayout} />;
}
