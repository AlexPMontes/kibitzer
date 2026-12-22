import logo from "../../../assets/logo.svg";
import styles from "./Brand.module.css";

export function Brand() {
  return (
    <span className={styles.brand}>
      <img src={logo} alt="" width={22} height={22} />
      Kibitzer
    </span>
  );
}
