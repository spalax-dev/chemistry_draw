/** Composition root: builds the app shell and hands it to the presentational view. */

import { AppView } from "../ui/AppView";
import { useResponsiveViewport } from "./hooks/useResponsiveViewport";
import { useAppShell } from "./useAppShell";

/** Renders the shell built by `useAppShell` and binds the responsive viewport. */
function App() {
  useResponsiveViewport();
  const shell = useAppShell();
  return <AppView shell={shell} />;
}

export default App;
