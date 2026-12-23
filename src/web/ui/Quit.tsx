import { useAppStore } from "../store.ts";
import { Brand } from "./Brand.tsx";
import { Icon } from "./Icon.tsx";
import styles from "./Quit.module.css";

export function QuitButton() {
  const canQuit = useAppStore((state) => state.canQuit && state.status === "open");
  const quit = useAppStore((state) => state.quit);
  if (!canQuit) return null;
  return (
    <button
      type="button"
      className={styles.quit}
      onClick={quit}
      title="Turn Kibitzer off"
      aria-label="Turn Kibitzer off"
    >
      <Icon name="power" />
    </button>
  );
}

/** What is left in a tab once Kibitzer is off. */
export function OffScreen() {
  return (
    <main className={styles.off}>
      <Brand />
      <h1>Kibitzer is off.</h1>
      <p>
        Your games and chats are saved. To use it again, click its icon or type <code>kibitzer</code> in a terminal.
      </p>
    </main>
  );
}
