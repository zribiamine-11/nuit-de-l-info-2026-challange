import { Link } from "react-router-dom";

export default function Placeholder({ title }: { title: string }) {
  return (
    <div className="placeholder">
      <h1>{title}</h1>
      <p>Cet écran arrive dans la prochaine version.</p>
      <Link to="/" className="btn btn-primary">
        Retour au cockpit
      </Link>
    </div>
  );
}
