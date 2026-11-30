export type Reel = {
  id: string
  title: string
  src: string
  poster: string
}

const reel = (id: string, title: string): Reel => ({
  id,
  title,
  src: `/reels/${id}.mp4`,
  poster: `/reels/${id}.jpg`,
})

/** Property walk-throughs — Rentals section. */
export const propertyReels: Reel[] = [
  reel('6705-sherman', '6705 Sherman St'),
  reel('avenue-q-b', '6835 Avenue Q, Unit B'),
  reel('avenue-f', '7304 Avenue F'),
  reel('903-wooding', '903 Wooding St'),
  reel('6707-sherman', '6707 Sherman St'),
  reel('70th-st', '1403 70th St'),
  reel('7425-avenue-h', '7425 Avenue H'),
  reel('6707-sherman-3b', '6707 Sherman St, Unit 3'),
  reel('7427-avenue-h', '7427 Avenue H'),
  reel('avenue-q-b-tour', '6835 Avenue Q, Unit B — Tour'),
  reel('7429-avenue-h', '7429 Avenue H'),
  reel('6707-sherman-3a', '6707 Sherman St, Unit 3 — Tour'),
]

/** Brand reels — About section. */
export const brandReels: Reel[] = [
  reel('brand-nci-properties', 'NCI Properties'),
  reel('brand-available-for-rent', 'Available for Rent'),
  reel('brand-rental-tips', 'Real Estate Tips'),
]
