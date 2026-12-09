import Link from 'next/link';

export default function CustomerFeatureUnavailable({ title, bookingLink = false }: { title: string; bookingLink?: boolean }) {
  return (
    <div className="not-found-page">
      <section aria-labelledby="feature-unavailable-title">
        <h1 id="feature-unavailable-title" className="font-orbitron">{title} temporarily unavailable</h1>
        {bookingLink && <p>You can still use a valid Happy Ticket when you book an eligible session.</p>}
        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap', marginTop: 24 }}>
          {bookingLink && <Link href="/book" className="btn btn-primary">Book a Slot</Link>}
          <Link href="/" className={`btn ${bookingLink ? 'btn-ghost' : 'btn-primary'}`}>Back to Home</Link>
        </div>
      </section>
    </div>
  );
}
