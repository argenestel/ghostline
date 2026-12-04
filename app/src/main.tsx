import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react'
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui'
import { Theme } from '@radix-ui/themes'
import { Toaster } from 'sonner'
import { errText } from './format'
import { notifications } from './notifications'
import '@fontsource-variable/instrument-sans'
import '@radix-ui/themes/styles.css'
import '@solana/wallet-adapter-react-ui/styles.css'
import './index.css'
import App from './App.tsx'
import { CatalogGate } from './components/CatalogGate'
import { isMainnet, RPC_URL } from './config'

// Wallets are discovered through the Wallet Standard on devnet only.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Theme appearance="dark" grayColor="gray" accentColor="gray" radius="small" scaling="100%">
      {isMainnet ? <CatalogGate><App /></CatalogGate> : (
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
