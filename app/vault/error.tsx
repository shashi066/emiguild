'use client';
export default function VaultError({ reset }: { reset: () => void }) {
  return <div className="container page-wrapper" role="alert"><h1>Could not load My Rewards</h1><button className="btn btn-primary" onClick={reset}>Try again</button></div>;
}
