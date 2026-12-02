// Metro inline requires run a module on first use. These modules subscribe to events or
// register handlers at module scope, so they must load at startup to see early events.
import "./features/observability/diagnosticsSetting";
import "./features/terminal/terminalKeyboardShowing";
import "./features/home/thread-undo-notice";
import "./state/use-selected-thread-requests";
import "./state/use-composer-drafts";
