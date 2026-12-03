/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect } from 'react';
import { ControllerPage } from './pages/ControllerPage';
import { ScreenPage } from './pages/ScreenPage';
import { navigate, useLocationState } from './utils/router';

export default function App() {
  const { pathname } = useLocationState();
  const normalized = pathname.replace(/\/+$/, '') || '/';

  useEffect(() => {
    if (normalized !== '/screen' && normalized !== '/controller') {
      navigate('/screen', true);
    }
  }, [normalized]);

  if (normalized === '/controller') {
    return <ControllerPage />;
  }

  return <ScreenPage />;
}
