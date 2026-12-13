import { create } from 'zustand'
import { defaultPricing, type Pricing } from '../../services/billing/prices.js'
import { useSettings } from '../../services/settings.js'

export const currencyKey = 'chat-demo:estimate-currency'
export const readPricing = (): Pricing => {
  const fallback = useSettings.getState().locale === 'zh-CN' ? 'CNY' : 'USD'
  try {
    const currency = localStorage.getItem(currencyKey)
    return {
      ...defaultPricing,
      currency: currency === 'USD' || currency === 'CNY' ? currency : fallback,
    }
  } catch {
    return { ...defaultPricing, currency: fallback }
  }
}

export const useBilling = create(() => ({
  open: false,
  sessionId: undefined as string | undefined,
  messageId: undefined as string | undefined,
}))

export const openBilling = (sessionId: string, messageId: string) =>
  useBilling.setState({ open: true, sessionId, messageId })

export const closeBilling = () => useBilling.setState({ open: false })

export const BillingIcon = () => (
  <svg
    width="17"
    height="17"
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.45"
    aria-hidden="true"
  >
    <ellipse cx="10" cy="5" rx="6.5" ry="3" />
    <path d="M3.5 5v10a6.5 3 0 0 0 13 0V5M3.5 10a6.5 3 0 0 0 13 0" />
  </svg>
)
