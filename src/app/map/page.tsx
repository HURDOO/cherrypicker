'use client';

import dynamic from 'next/dynamic';

// Client only: the map reads the last remembered centre from localStorage on first render.
const NearbyStoreMap = dynamic(
    () => import('@/components/map/NearbyStoreMap').then(module => module.NearbyStoreMap),
    { ssr: false },
);

export default function MapPage() {
    return <NearbyStoreMap />;
}
