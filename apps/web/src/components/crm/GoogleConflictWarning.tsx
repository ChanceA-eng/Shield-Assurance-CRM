'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

export function useGoogleConflictWarning(container?: RefObject<HTMLElement>): { confirm: () => Promise<boolean>; warning: JSX.Element } {
  const [open, setOpen] = useState(false);
  const pending = useRef<((confirmed: boolean) => void) | null>(null);
  const finish = useCallback((confirmed: boolean): void => {
    const resolve = pending.current;
    pending.current = null;
    setOpen(false);
    resolve?.(confirmed);
  }, []);
  useEffect(() => () => { pending.current?.(false); pending.current = null; }, []);
  const confirm = useCallback((): Promise<boolean> => new Promise((resolve) => {
    if (pending.current) {
      resolve(false);
      return;
    }
    pending.current = resolve;
    setOpen(true);
  }), []);
  const warning = <Dialog.Root open={open} onOpenChange={(value) => { if (!value) finish(false); }}>
    <Dialog.Portal container={container?.current?.closest('dialog') ?? undefined}><Dialog.Overlay className="fixed inset-0 z-[130] bg-cui-dark/40 backdrop-blur-sm" />
      <Dialog.Content className="fixed left-1/2 top-1/2 z-[130] w-[calc(100%_-_2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white p-5 shadow-panel">
        <Dialog.Title className="text-lg font-semibold">Google Calendar conflict</Dialog.Title>
        <Dialog.Description className="mt-2 text-sm text-cui-text">This time overlaps an event on the agent&apos;s Google Calendar. Book anyway?</Dialog.Description>
        <div className="mt-5 flex justify-end gap-2"><button type="button" className="crm-button" onClick={() => finish(false)}>Choose another time</button>
          <button type="button" className="crm-button-primary" onClick={() => finish(true)}>Book anyway</button></div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
  return { confirm, warning };
}
