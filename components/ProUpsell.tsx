import { CheckoutButton } from '@/components/PricingClient';

/** Shown on Pro pages to Basic subscribers. The button upgrades in place. */
export function ProUpsell() {
  return (
    <section className="border border-border p-8">
      <h2 className="font-display text-2xl tracking-tight">Application kits are on Pro</h2>
      <p className="mt-3 max-w-prose text-[0.9375rem] text-muted-foreground">
        Save your standard answers once. For each match, Claude drafts answers to that job&apos;s
        real questions and a cover letter from your resume and your saved answers. You review
        everything, then apply on the company&apos;s own page. $19 / month, prorated from today.
      </p>
      <div className="mt-6 max-w-xs">
        <CheckoutButton priceKey="pro_monthly" label="Upgrade to Pro" />
      </div>
    </section>
  );
}
