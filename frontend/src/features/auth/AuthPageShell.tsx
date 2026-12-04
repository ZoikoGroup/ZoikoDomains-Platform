'use client';

import React from 'react';
import DotField from '@/components/ui/DotField';

interface AuthPageShellProps {
  children: React.ReactNode;
}

export function AuthPageShell({ children }: AuthPageShellProps) {
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-x-hidden bg-[#fafafa] px-4 py-4">
      <div className="pointer-events-none fixed inset-0 z-0" aria-hidden="true">
        <DotField
          lightMode={true}
          pattern="grid"
          dotRadius={1.35}
          dotSpacing={18}
          gradientFrom="#252820"
          gradientTo="#65a30d"
          gradientAngle={135}
          glowColor="#65a30d"
          glowRadius={160}
          glowIntensity={0.50}
          baseOpacity={0.25}
          opacity={0.80}
          cursorRadius={200}
          bulgeStrength={0.45}
          interactive={true}
          holdToZoom={true}
          intro={true}
        />
      </div>
      <div className="relative z-10 flex w-full justify-center">
        {children}
      </div>
    </main>
  );
}
