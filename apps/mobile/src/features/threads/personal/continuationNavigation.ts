/** The fork can reach the shell stream before the continuation RPC finishes saving context. */
export async function withContinuationShell(input: {
  watch: (ready: () => void) => () => void;
  present: () => boolean;
  wait: () => Promise<boolean>;
  stillAtOrigin: () => boolean;
  onReady: () => void;
  open: () => void;
  missing: () => void;
  run: () => Promise<boolean>;
}) {
  let observed = false;
  const ready = () => {
    if (observed) return;
    observed = true;
    input.onReady();
    if (input.stillAtOrigin()) input.open();
  };
  const unsubscribe = input.watch(ready);
  try {
    if (input.present()) ready();
    if (!(await input.run()) || observed || !input.stillAtOrigin()) return;
    if (await input.wait()) ready();
    else if (input.stillAtOrigin()) input.missing();
  } finally {
    unsubscribe();
  }
}
