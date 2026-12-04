import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react'
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui'
import { Text, Theme } from '@radix-ui/themes'
import { Toaster } from 'sonner'
import { errText } from './format'
import { notifications } from './notifications'
import '@fontsource-variable/instrument-sans'
import '@radix-ui/themes/styles.css'
import '@solana/wallet-adapter-react-ui/styles.css'
import './index.css'
import App from './App.tsx'
import { isMainnet, RPC_URL } from './config'
import { loadMarkets } from './markets'

async function start() {
  const root = createRoot(document.getElementById('root')!)
  let catalogFailed = false
  if (isMainnet) {
    try { await loadMarkets() } catch { catalogFailed = true }
  }

  // Wallets are discovered through the Wallet Standard on devnet only.
  root.render(
    <StrictMode>
      <Theme appearance="dark" grayColor="gray" accentColor="gray" radius="small" scaling="100%">
        {isMainnet ? (catalogFailed ? (
          <main className="secondary-view"><Text role="alert">Could not load Phoenix markets. Reload to try again.</Text></main>
        ) : <App />) : (
          <>
            <ConnectionProvider endpoint={RPC_URL} config={{ commitment: 'confirmed', disableRetryOnRateLimit: true }}>
              <WalletProvider wallets={[]} autoConnect onError={(error) => notifications.show({ title: 'Wallet', message: errText(error), color: 'short', autoClose: 6000 })}>
                <WalletModalProvider>
                  <App />
                </WalletModalProvider>
              </WalletProvider>
            </ConnectionProvider>
            <Toaster theme="dark" position="bottom-right" />
          </>
        )}
      </Theme>
    </StrictMode>,
  )
}

void start()
