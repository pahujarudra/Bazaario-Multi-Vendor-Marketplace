import { Link } from 'react-router-dom';
import { useCart } from '../CartContext';
import type { Product } from '../types';
import { Money, ProductImage } from './UI';

export function ProductCard({ product }: { product: Product }) {
  const { add } = useCart();
  const soldOut = product.stock < 1;

  return (
    <article className="product-card">
      <Link to={`/product/${product.id}`} className="product-media">
        <ProductImage src={product.imageUrl} alt={product.name} />
        <span className="product-category">{product.category}</span>
      </Link>
      <div className="product-body">
        <Link to={`/shops/${product.vendorSlug}`} className="product-vendor">
          {product.vendorName}
        </Link>
        <Link to={`/product/${product.id}`} className="product-name">
          {product.name}
        </Link>
        <div className="product-foot">
          <div>
            <span className="price">
              <Money cents={product.priceCents} />
            </span>
            <span className={`stock ${soldOut ? 'out' : ''}`}>{soldOut ? 'Sold out' : `${product.stock} in stock`}</span>
          </div>
          <button
            type="button"
            className="btn btn-small btn-primary"
            disabled={soldOut}
            onClick={() => add(product, 1)}
          >
            {soldOut ? '—' : 'Add'}
          </button>
        </div>
      </div>
    </article>
  );
}
