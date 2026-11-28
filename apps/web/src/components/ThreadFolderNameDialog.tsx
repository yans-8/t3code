import { normalizeThreadFolderName } from "@t3tools/client-runtime/state/thread-folders";
import { T, useGT } from "gt-react";
import { useEffect, useId, useState } from "react";
import { create } from "zustand";

import { Button } from "./ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

type Request = {
  readonly mode: "create" | "rename";
  readonly initialName: string;
  readonly resolve: (name: string | null) => void;
};
const useRequest = create<{ request: Request | null }>(() => ({ request: null }));

/** Asks for a folder name; null when dismissed. */
export function requestThreadFolderName(
  mode: Request["mode"],
  initialName = "",
): Promise<string | null> {
  useRequest.getState().request?.resolve(null);
  return new Promise((resolve) => useRequest.setState({ request: { mode, initialName, resolve } }));
}

function finish(name: string | null) {
  const request = useRequest.getState().request;
  useRequest.setState({ request: null });
  request?.resolve(name);
}

export function ThreadFolderNameDialogHost() {
  const request = useRequest((state) => state.request);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolves a pending name request with null when the host unmounts
  useEffect(() => () => finish(null), []);
  return request ? <ThreadFolderNameDialog request={request} /> : null;
}

function ThreadFolderNameDialog({ request }: { request: Request }) {
  const gt = useGT();
  const id = useId();
  const [name, setName] = useState(request.initialName);
  const normalized = normalizeThreadFolderName(name);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) finish(null);
      }}
    >
      <DialogPopup className="sm:max-w-sm">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (normalized !== null) finish(normalized);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {request.mode === "create" ? <T>New folder</T> : <T>Rename folder</T>}
            </DialogTitle>
            <DialogDescription>
              <T>Folders group threads in the sidebar, whatever folder they work in.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Label className="flex flex-col items-stretch" htmlFor={`${id}-name`}>
              <T context="folder name field label">Name</T>
              <Input
                nativeInput
                id={`${id}-name`}
                autoFocus
                maxLength={64}
                value={name}
                placeholder={gt("Client work", { $context: "example folder name" })}
                onChange={(event) => setName(event.target.value)}
              />
            </Label>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => finish(null)}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={normalized === null}>
              {request.mode === "create" ? (
                <T context="verb, create a folder">Create</T>
              ) : (
                <T context="verb, rename a folder">Rename</T>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
