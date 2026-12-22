import type { EquityStreet } from '../../../domain/storage';
import { formatNumber, t } from '../../../i18n';

export function formatAmount(valueBb: number, unit: 'bb' | '₪'): string {
  const num = formatNumber(valueBb, { maximumFractionDigits: 1 });
  return unit === '₪' ? `₪${num}` : `${num} bb`;
}

export function formatSignedAmount(valueBb: number, unit: 'bb' | '₪'): string {
  const abs = formatNumber(Math.abs(valueBb), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const sign = valueBb > 0 ? '+' : valueBb < 0 ? '-' : '';
  return unit === '₪' ? `${sign}₪${abs}` : `${sign}${abs} bb`;
}

export function formatStreetName(street: EquityStreet): string {
  switch (street) {
    case 'preflop':
      return t('recorder.street.preflop');
    case 'flop':
      return t('recorder.street.flop');
    case 'turn':
      return t('recorder.street.turn');
    case 'river':
      return t('recorder.street.river');
  }
}

export function formatActionWord(actionType: string): string {
  switch (actionType) {
    case 'fold':
      return t('recorder.tickets.fold');
    case 'check':
      return t('recorder.tickets.check');
    case 'call':
      return t('recorder.tickets.call');
    case 'bet':
      return t('recorder.tickets.bet');
    case 'raise':
      return t('recorder.tickets.raise');
    case 'all_in':
      return t('recorder.tickets.allIn');
    default:
      return actionType;
  }
}
