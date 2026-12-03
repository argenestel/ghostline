import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react'
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui'
import { TooltipProvider } from '@/components/ui/tooltip'
import '@solana/wallet-adapter-react-ui/styles.css'
import './index.css'
import App from './App.tsx'
import { RPC_URL } from './config'

// Wallets are discovered through the Wallet Standard (Phantom, Solflare, Backpack, Jupiter, …), so no adapter list is needed.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConnectionProvider endpoint={RPC_URL} config={{ commitment: 'confirmed', disableRetryOnRateLimit: true }}>
      <WalletProvider wallets={[]} autoConnect>
        <WalletModalProvider>
          <TooltipProvider delayDuration={150}>
            <App />
          </TooltipProvider>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  </StrictMode>,
)
