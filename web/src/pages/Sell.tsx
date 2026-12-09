import { Link } from 'react-router-dom';

export default function Sell() {
  return (
    <div className="stack">
      <section className="sell-hero">
        <div>
          <span className="eyebrow">For independent sellers</span>
          <h1>Your shop. Your stock. Our checkout.</h1>
          <p>
            Open a shop on Bazaario in minutes. List products, set your prices, and ship only the lines that belong
            to you. The marketplace handles the customer, the cart and the order.
          </p>
          <div className="hero-actions">
            <Link to="/register?role=vendor" className="btn btn-primary">
              Open a shop
            </Link>
            <Link to="/login" className="btn btn-ghost">
              I already sell here
            </Link>
          </div>
        </div>
        <ol className="steps">
          <li>
            <span>1</span>
            <div>
              <strong>Create a seller account</strong>
              <p className="muted">Your shop is created in a pending state.</p>
            </div>
          </li>
          <li>
            <span>2</span>
            <div>
              <strong>Get approved</strong>
              <p className="muted">An admin reviews the shop, then your listings go live.</p>
            </div>
          </li>
          <li>
            <span>3</span>
            <div>
              <strong>List and fulfil</strong>
              <p className="muted">Add products, track stock, and mark your order lines shipped.</p>
            </div>
          </li>
        </ol>
      </section>

      <section className="feature-row">
        <div className="panel">
          <h3>One catalog, many shops</h3>
          <p className="muted">Shoppers filter across every seller, then check out once.</p>
        </div>
        <div className="panel">
          <h3>Stock that stays honest</h3>
          <p className="muted">Checkout reserves stock in the catalog service inside a transaction.</p>
        </div>
        <div className="panel">
          <h3>Only your lines</h3>
          <p className="muted">Your seller hub shows your items from each order, not the whole basket.</p>
        </div>
      </section>
    </div>
  );
}
