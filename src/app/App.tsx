/** Composition root: builds the app shell and hands it to the presentational view. */

import { AppView } from "../ui/AppView";
import { useAppShell } from "./useAppShell";

/** Renders the shell built by `useAppShell`. */
function App() {
  return <AppView shell={useAppShell()} />;
}

export default App;
