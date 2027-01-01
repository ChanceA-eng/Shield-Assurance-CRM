'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { FileText, X } from 'lucide-react';
import { useState } from 'react';
import ClientMaterialsLibrary from '../crm/ClientMaterialsLibrary';

export default function WelcomePacketsTool(): JSX.Element {
  const [open, setOpen] = useState(false);
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild>
      <button type="button" className="group flex min-h-14 w-full flex-col items-center justify-center gap-2 rounded-md bg-white px-2 py-3 text-center hover:bg-cui-light/60">
        <span className="flex h-10 w-16 items-center justify-center rounded-md bg-cui-primary/10 text-cui-primary">
          <FileText className="h-6 w-6" aria-hidden="true" />
        </span>
        <span className="line-clamp-2 text-sm font-semibold text-cui-text">Welcome Packets (WP)</span>
      </button>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[70] bg-black/50" />
      <Dialog.Content className="fixed inset-3 z-[71] mx-auto flex max-h-[calc(100dvh-1.5rem)] max-w-5xl flex-col overflow-hidden rounded-xl bg-cui-panel shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-cui-border bg-white px-4 py-3">
          <Dialog.Title className="text-lg font-bold text-cui-text">Welcome Packets (WP)</Dialog.Title>
          <Dialog.Close className="rounded p-2 text-cui-muted hover:bg-cui-light" aria-label="Close Welcome Packets">
            <X className="h-5 w-5" aria-hidden="true" />
          </Dialog.Close>
        </div>
        <Dialog.Description className="sr-only">View, print, download, upload, and remove agency welcome packet files.</Dialog.Description>
        <div className="overflow-y-auto p-4">
          {open ? <ClientMaterialsLibrary showBack={false} /> : null}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
