import { BRAND, currentYear } from '../../lib/brand'

export function AppFooter() {
  return (
    <footer className="app-footer-brand no-print" aria-label="Footer">
      <div className="app-footer-brand-inner">
        <div className="app-footer-copy">© {currentYear()} El-Elyon Learning Centre</div>
        <div>Powered by {BRAND.poweredBy}</div>
        <div>Contact: {BRAND.contact}</div>
      </div>
    </footer>
  )
}
