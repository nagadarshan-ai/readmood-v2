import React from 'react';
import { ExternalLink } from 'lucide-react';
import { BookPrice } from '../api/types';
import { Button } from './Button';
import { PlatformLogo } from './PlatformLogo';
import { httpsUrl } from '../../shared/safeUrl.ts';

interface PriceRowProps {
  priceItem: BookPrice;
  onView?: (platform: string, url: string) => void;
  className?: string;
}

export const PriceRow: React.FC<PriceRowProps> = ({ priceItem, onView, className = '' }) => {
  const isFree = priceItem.price === 0;
  const hasPrice = priceItem.price !== null && priceItem.price !== undefined;

  const handleOpen = () => {
    // Store links come from book data: only ever open https URLs.
    const url = httpsUrl(priceItem.url);
    if (!url) return;
    if (onView) {
      onView(priceItem.platform, url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div
      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-[10px] bg-[var(--color-card)] border border-[var(--color-line)] hover:border-[var(--color-ink)]/30 transition-colors ${className}`}
    >
      {/* Platform Logo, Title & Format */}
      <div className="flex items-center gap-3">
        <PlatformLogo platform={priceItem.platform} className="w-9 h-9" size={36} />
        <div>
          <div className="flex items-center gap-2">
            <h5 className="text-sm font-semibold text-[var(--color-ink)]">{priceItem.platform}</h5>
            <span className="text-xs text-[var(--color-muted)]">·</span>
            <span className="text-xs font-medium text-[var(--color-muted)]">{priceItem.format}</span>
          </div>
          <p className="text-[11px] text-[var(--color-muted)] mt-0.5">
            {!hasPrice
              ? 'See current price on the store'
              : priceItem.isEstimate
              ? 'Approximate, not live'
              : priceItem.lastChecked || 'Check the store for the current price'}
          </p>
        </div>
      </div>

      {/* Price & Action Button */}
      <div className="flex items-center justify-between sm:justify-end gap-4">
        <div className="text-right">
          {isFree ? (
            <span className="text-sm font-bold text-[#2F6B4F] dark:text-[#3D8463]">
              Free (Borrow)
            </span>
          ) : hasPrice ? (
            <span
              className="text-base font-serif font-bold text-[var(--color-ink)] tabular-nums"
              title={priceItem.isEstimate ? 'Approximate price, not fetched live' : undefined}
            >
              {priceItem.isEstimate ? '~' : ''}
              {priceItem.currency}
              {priceItem.price}
              {priceItem.isEstimate && <span className="sr-only"> (approximate)</span>}
            </span>
          ) : (
            <span className="text-xs text-[var(--color-muted)] italic">Check price</span>
          )}
        </div>

        <Button
          variant="secondary"
          size="sm"
          onClick={handleOpen}
          icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />}
          iconPosition="right"
          aria-label={`View on ${priceItem.platform}`}
        >
          View on {priceItem.platform}
        </Button>
      </div>
    </div>
  );
};

interface PricePanelProps {
  prices: BookPrice[];
  className?: string;
  onView?: (platform: string, url: string) => void;
}

export const PricePanel: React.FC<PricePanelProps> = ({ prices, className = '', onView }) => {
  const sortedPrices = [...prices].sort((a, b) => {
    if (a.price === null && b.price === null) return 0;
    if (a.price === null) return 1;
    if (b.price === null) return -1;
    return a.price - b.price;
  });

  return (
    <div className={`space-y-2.5 ${className}`}>
      <div className="space-y-2">
        {sortedPrices.map((item, idx) => (
          <PriceRow key={`${item.platform}-${item.format}-${idx}`} priceItem={item} onView={onView} />
        ))}
      </div>
      <p className="text-[11px] text-[var(--color-muted)] italic pt-1">
        {prices.some((p) => p.isEstimate && p.price !== null)
          ? 'Prices marked ~ are approximate and not fetched live from the stores. Open a store to see today’s price.'
          : 'ReadMood doesn’t track live store prices. Open a store to see today’s price.'}
      </p>
    </div>
  );
};
