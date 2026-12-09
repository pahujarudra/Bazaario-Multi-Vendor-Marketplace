import { Link } from 'react-router-dom';
import { EmptyState } from '../components/UI';

export default function NotFound() {
  return (
    <EmptyState title="Page not found">
      <Link to="/">Back to the marketplace</Link>.
    </EmptyState>
  );
}
