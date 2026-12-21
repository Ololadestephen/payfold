import logo from "../assets/fold.svg";
export function Brand() {
  return (
    <a href="/" className="brand" aria-label="Payfold home">
      <img width="34" height="36" src={logo} alt="" />
      Payfold
    </a>
  );
}
