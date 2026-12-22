import "server-only";

import { unstable_cache } from "next/cache";
import {
  mapBlobsToGalleryPhotos,
  photos,
  type GalleryBlob,
  type GalleryPhoto,
} from "@/data/gallery";
import { listR2Objects, type R2ObjectBinding } from "@/lib/r2-storage";

const GALLERY_PREFIX = "gallery/";

function toGalleryBlob(object: R2ObjectBinding): GalleryBlob {
  const relativeKey = object.key.slice(GALLERY_PREFIX.length);
  const encodedKey = relativeKey
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return {
    url: `/api/gallery/${encodedKey}`,
    pathname: object.key,
    size: object.size,
  };
}

const fetchCachedGalleryPhotos = unstable_cache(
  async (): Promise<GalleryPhoto[]> => {
    try {
      const objects = await listR2Objects(GALLERY_PREFIX);
      return mapBlobsToGalleryPhotos(objects.map(toGalleryBlob));
    } catch (error) {
      console.warn("[gallery] Could not list R2 gallery objects, using bundled photos:", error);
      return photos;
    }
  },
  ["r2-gallery-list"],
  { revalidate: 86400, tags: ["gallery-blobs", "life-moments"] }
);

export async function getGalleryPhotos(): Promise<GalleryPhoto[]> {
  return fetchCachedGalleryPhotos();
}
