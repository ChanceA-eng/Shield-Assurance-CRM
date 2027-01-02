'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { ArrowLeft, FileText, Settings2, X } from 'lucide-react';
import { useState } from 'react';
import ClientMaterialsLibrary from '../crm/ClientMaterialsLibrary';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';

export default function WelcomePacketsTool(): JSX.Element {
  const [open, setOpen] = useState(false);
  const [manager, setManager] = useState(false);
  const [manage, setManage] = useState(false);
  const [dirty, setDirty] = useState(false);
  const { confirmDiscard } = useUnsavedChanges(open && manage && dirty);
  const close = (): boolean => {
    if (!confirmDiscard()) return false;
    setOpen(false); setManage(false); setDirty(false);
    return true;
  };
  return <Dialog.Root open={open} onOpenChange={(next) => {
    if (next) setOpen(true);
    else void close();
  }}>
    <Dialog.Trigger asChild>
      <button type="button" className="group flex min-h-14 w-full flex-col items-center justify-center gap-2 rounded-md bg-white px-2 py-3 text-center hover:bg-cui-light/60">
        <span className="flex h-10 w-16 items-center justify-center rounded-md bg-cui-primary/10 text-cui-primary">
          <FileText className="h-6 w-6" aria-hidden="true" />
        </span>
        <span className="line-clamp-2 text-sm font-semibold text-cui-text">Welcome Packets</span>
      </button>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[70] bg-black/50" />
      <Dialog.Content className="fixed inset-3 z-[71] mx-auto flex max-h-[calc(100dvh-1.5rem)] max-w-5xl flex-col overflow-hidden rounded-xl bg-cui-panel shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-cui-border bg-white px-4 py-3">
          <div className="flex items-center gap-2">
            {manage ? <button type="button" className="crm-button min-h-8 px-2 py-1" onClick={() => {
              if (confirmDiscard()) { setManage(false); setDirty(false); }
            }}><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back</button> : null}
            <Dialog.Title className="text-lg font-bold text-cui-text">{manage ? 'Manage Welcome Packets' : 'Welcome Packets'}</Dialog.Title>
          </div>
          <div className="flex items-center gap-2">
            {!manage && manager ? <button type="button" className="crm-button min-h-8 px-2 py-1" onClick={() => setManage(true)}>
              <Settings2 className="h-4 w-4" aria-hidden="true" /> Manage
            </button> : null}
            <button type="button" className="rounded p-2 text-cui-muted hover:bg-cui-light" aria-label="Close Welcome Packets" onClick={close}>
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
        <Dialog.Description className="sr-only">View, print, download, upload, and remove agency welcome packet files.</Dialog.Description>
        <div className="overflow-y-auto p-4">
          {open ? <ClientMaterialsLibrary showBack={false} manage={manage} onManagerChange={setManager} onDirtyChange={setDirty} /> : null}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
