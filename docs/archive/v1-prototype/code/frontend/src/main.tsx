import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import Workspace from './Workspace';

import './styles.css';
import './pipeline.css';
import './theme.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Workspace />
  </StrictMode>,
);
