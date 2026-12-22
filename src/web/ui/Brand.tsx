import logo from "../favicon.svg"; // assets/logo.svg with a larger eye, for small sizes
import styles from "./Brand.module.css";

export function Brand() {
  return (
    <span className={styles.brand}>
      <img src={logo} alt="" width={22} height={22} />
      Kibitzer
    </span>
  );
}
