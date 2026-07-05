import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import CityLab from './components/CityLab'
import './styles.css'

// #citylab is the hidden city-diorama workbench (see CityLab.tsx)
const Root = window.location.hash.startsWith('#citylab') ? CityLab : App

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
