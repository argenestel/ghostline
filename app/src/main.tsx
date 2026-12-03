import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react'
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui'
import { Theme } from '@radix-ui/themes'
import { Toaster } from 'sonner'
import '@fontsource-variable/instrument-sans'
import '@radix-ui/themes/styles.css'
import '@solana/wallet-adapter-react-ui/styles.css'
import './index.css'
import App from './App.tsx'
import { RPC_URL } from './config'

// Wallets are discovered through the Wallet Standard.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Theme appearance="dark" grayColor="sand" accentColor="cyan" radius="small" scaling="100%">
      <ConnectionProvider endpoint={RPC_URL} config={{ commitment: 'confirmed', disableRetryOnRateLimit: true }}>
        <WalletProvider wallets={[]} autoConnect>
          <WalletModalProvider>
            <App />
          </WalletModalProvider>
        </WalletProvider>
      </ConnectionProvider>
      <Toaster theme="dark" position="bottom-right" />
    </Theme>
  </StrictMode>,
)
