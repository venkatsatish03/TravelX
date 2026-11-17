/**
 * MOCK DATA ONLY. Discussions have no backend yet; this file is the single source for the
 * Community → Discussions tab. Nothing here is fetched or saved. Ages are relative to app start
 * so "time ago" stays believable.
 */

export interface MockComment {
  id: string;
  author: string;
  hoursAgo: number;
  score: number;
  body: string;
  replies?: MockComment[];
}

export interface MockDiscussion {
  id: string;
  title: string;
  body: string;
  author: string;
  hoursAgo: number;
  score: number;
  tags: string[];
  comments: MockComment[];
}

export const MOCK_DISCUSSIONS: MockDiscussion[] = [
  {
    id: 'mock-spiti',
    title: 'Best time for Spiti?',
    body: 'Planning a 9-day Spiti circuit from Delhi with two friends. We want clear roads and open homestays but not peak crowds. Is mid-June too early for the Kunzum side, or should we wait till September?',
    author: 'Ananya Iyer',
    hoursAgo: 5,
    score: 42,
    tags: ['Himachal', 'Road trip', 'Season'],
    comments: [
      { id: 'mock-spiti-1', author: 'Karan Thakur', hoursAgo: 4, score: 18, body: 'Mid-June is fine via Shimla–Kinnaur. Kunzum usually opens late May/June but check the HRTC updates the week before. September is the sweet spot: clear skies, fewer bikers.', replies: [{ id: 'mock-spiti-1r', author: 'Ananya Iyer', hoursAgo: 3, score: 4, body: 'Thanks! Going in via Kinnaur makes sense for acclimatising too.' }] },
      { id: 'mock-spiti-2', author: 'Rohit Negi', hoursAgo: 3, score: 9, body: 'Carry cash. ATMs after Kaza are unreliable and network is only BSNL/Jio in patches.' },
      { id: 'mock-spiti-3', author: 'Meera Kapoor', hoursAgo: 1, score: 3, body: 'We did late September last year. Langza and Komic were stunning, but nights were already near zero.' },
    ],
  },
  {
    id: 'mock-goa-monsoon',
    title: 'Goa in monsoon: worth it?',
    body: 'Hotels are a third of the December price in July. Is the monsoon actually fun, or will we just sit indoors for 4 days? Not big on beach shacks, more into food and drives.',
    author: 'Vikram Shetty',
    hoursAgo: 11,
    score: 35,
    tags: ['Goa', 'Monsoon', 'Budget'],
    comments: [
      { id: 'mock-goa-1', author: 'Leena D’Souza', hoursAgo: 10, score: 21, body: 'Totally worth it if you like green. Dudhsagar, Netravali, the Chorla Ghat drive, and every feni bar in Panjim is open. Just skip the sea, it’s rough and swimming is banned.' },
      { id: 'mock-goa-2', author: 'Arjun Menon', hoursAgo: 8, score: 6, body: 'Rent a car, not a scooter. Rain comes sideways.', replies: [{ id: 'mock-goa-2r', author: 'Vikram Shetty', hoursAgo: 7, score: 2, body: 'Ha, noted. Car it is.' }] },
    ],
  },
  {
    id: 'mock-tatkal',
    title: 'IRCTC Tatkal tips',
    body: 'Keep losing Tatkal tickets for Chennai–Madurai in under a minute. What actually works in 2026? Master list, UPI, something else?',
    author: 'Siddharth Rao',
    hoursAgo: 20,
    score: 57,
    tags: ['Trains', 'IRCTC', 'Tips'],
    comments: [
      { id: 'mock-tatkal-1', author: 'Pooja Nair', hoursAgo: 19, score: 31, body: 'Fill the master passenger list the day before, log in at 9:58 (AC opens 10:00, sleeper 11:00) and pay with UPI autopay. Cards with OTP are the slowest step.' },
      { id: 'mock-tatkal-2', author: 'Harish Kumar', hoursAgo: 17, score: 12, body: 'Have a second train in mind. If the first shows WL in the first 20 seconds, switch immediately.' },
      { id: 'mock-tatkal-3', author: 'Divya Krishnan', hoursAgo: 15, score: 5, body: 'Premium Tatkal is pricier but often has seats left after normal Tatkal is gone.', replies: [{ id: 'mock-tatkal-3r', author: 'Siddharth Rao', hoursAgo: 14, score: 3, body: 'Didn’t know that, will check next time.' }] },
      { id: 'mock-tatkal-4', author: 'Nikhil Joshi', hoursAgo: 9, score: 2, body: 'Wired connection on a laptop beats phone data for me, every time.' },
    ],
  },
  {
    id: 'mock-gokarna',
    title: 'Hyderabad → Gokarna by train or bus?',
    body: 'Two of us, long weekend. There’s no direct train, so it’s either train to Hubli + cab, or an overnight sleeper bus to Gokarna. Which is less painful?',
    author: 'Sneha Reddy',
    hoursAgo: 28,
    score: 19,
    tags: ['Karnataka', 'Trains', 'Bus'],
    comments: [
      { id: 'mock-gokarna-1', author: 'Abhinav Varma', hoursAgo: 26, score: 11, body: 'Overnight KSRTC Airavat sleeper is the easiest. Drops you at Gokarna town around 8 am.' },
      { id: 'mock-gokarna-2', author: 'Rhea Fernandes', hoursAgo: 22, score: 7, body: 'Train to Hubli is more comfortable but the cab from Hubli is 3.5 hours through ghats. Bus wins for a short trip.', replies: [{ id: 'mock-gokarna-2r', author: 'Sneha Reddy', hoursAgo: 21, score: 1, body: 'Bus it is then. Thanks both!' }] },
    ],
  },
  {
    id: 'mock-hampi',
    title: 'Solo trip to Hampi: safe?',
    body: 'First solo trip, 26F. Thinking 3 days in Hampi in December, staying on the Virupapur Gadde side. Is it okay to cycle around alone and come back after sunset?',
    author: 'Priya Sharma',
    hoursAgo: 34,
    score: 48,
    tags: ['Karnataka', 'Solo', 'Safety'],
    comments: [
      { id: 'mock-hampi-1', author: 'Tanvi Kulkarni', hoursAgo: 33, score: 26, body: 'Did exactly this last year. Felt very safe in the day. After sunset the ruins are empty and unlit, so I’d be back at the guesthouse by 7.' },
      { id: 'mock-hampi-2', author: 'Farhan Ali', hoursAgo: 30, score: 8, body: 'Note the coracle ferry across the Tungabhadra stops around 5:30 pm. Plan the day around it.' },
      { id: 'mock-hampi-3', author: 'Ishita Bose', hoursAgo: 27, score: 6, body: 'Hire a guide for Vittala and Hazara Rama at least, they’re worth it and it helps to have someone local.' },
    ],
  },
  {
    id: 'mock-ladakh',
    title: 'Leh: fly in or drive via Manali?',
    body: 'One week only. Everyone says drive for acclimatisation, but that eats 2 days. Is flying in and resting 36 hours enough?',
    author: 'Aditya Malhotra',
    hoursAgo: 46,
    score: 24,
    tags: ['Ladakh', 'Altitude', 'Flights'],
    comments: [
      { id: 'mock-ladakh-1', author: 'Tsering Dolma', hoursAgo: 44, score: 15, body: 'Fly in, do nothing for the first full day, short walks on day two. Don’t go to Khardung La or Pangong before day three.' },
      { id: 'mock-ladakh-2', author: 'Gaurav Singh', hoursAgo: 40, score: 4, body: 'With a week, flying is the right call. Ask your doctor about Diamox.' },
    ],
  },
  {
    id: 'mock-kerala-family',
    title: 'Kerala with parents (60+): Munnar or Alleppey first?',
    body: 'Parents can manage short walks but not long drives. 6 days, flying into Kochi. How would you split it?',
    author: 'Rahul Pillai',
    hoursAgo: 60,
    score: 16,
    tags: ['Kerala', 'Family', 'Itinerary'],
    comments: [
      { id: 'mock-kerala-1', author: 'Anjali Menon', hoursAgo: 58, score: 9, body: 'Kochi 1 night, Munnar 2, back down to Alleppey houseboat 1 + Marari beach 1. Do the hills while everyone has energy.', replies: [{ id: 'mock-kerala-1r', author: 'Rahul Pillai', hoursAgo: 55, score: 2, body: 'That split looks perfect, thank you.' }] },
      { id: 'mock-kerala-2', author: 'Suresh Iyer', hoursAgo: 50, score: 3, body: 'The Kochi–Munnar road is winding. Keep motion-sickness tablets handy for parents.' },
    ],
  },
  {
    id: 'mock-varanasi',
    title: 'Varanasi in 2 days: what to skip?',
    body: 'Arriving by Vande Bharat, leaving next evening. Want Ganga aarti, a boat ride and good food without rushing.',
    author: 'Neha Gupta',
    hoursAgo: 72,
    score: 29,
    tags: ['Uttar Pradesh', 'Short trip', 'Food'],
    comments: [
      { id: 'mock-varanasi-1', author: 'Amit Tiwari', hoursAgo: 70, score: 17, body: 'Sunrise boat from Assi, evening aarti at Dashashwamedh (get there 45 min early). Skip Sarnath if you only have 2 days.' },
      { id: 'mock-varanasi-2', author: 'Kavya Joshi', hoursAgo: 66, score: 10, body: 'Kachori sabzi for breakfast and malaiyo if it’s winter. Blue Lassi is touristy but still good.' },
      { id: 'mock-varanasi-3', author: 'Manish Yadav', hoursAgo: 61, score: 1, body: 'Stay near the ghats, not in the cantonment. Saves an hour of traffic each way.' },
    ],
  },
  {
    id: 'mock-meghalaya',
    title: 'Meghalaya without a car?',
    body: 'Want to see Cherrapunji, Dawki and the living root bridges. Is shared transport from Shillong realistic or do I need a driver?',
    author: 'Zoya Khan',
    hoursAgo: 96,
    score: 13,
    tags: ['Northeast', 'Backpacking'],
    comments: [
      { id: 'mock-meghalaya-1', author: 'Bah Lyngdoh', hoursAgo: 90, score: 8, body: 'Shared Sumos go to Sohra from Bara Bazar in the morning. Dawki is harder; a day cab is easier.' },
      { id: 'mock-meghalaya-2', author: 'Riya Das', hoursAgo: 80, score: 5, body: 'Stay in Nongriat village for the double-decker bridge. 3,500 steps each way, worth it.', replies: [{ id: 'mock-meghalaya-2r', author: 'Zoya Khan', hoursAgo: 78, score: 1, body: '3,500?! Okay, training starts now.' }] },
    ],
  },
  {
    id: 'mock-rajasthan',
    title: 'Jaipur–Jodhpur–Jaisalmer in 7 days by train',
    body: 'Doing the golden triangle of Rajasthan in January by train only. Any trains to avoid, and is one night in the Jaisalmer dunes enough?',
    author: 'Arnav Bhatt',
    hoursAgo: 130,
    score: 22,
    tags: ['Rajasthan', 'Trains', 'Winter'],
    comments: [
      { id: 'mock-rajasthan-1', author: 'Kriti Rathore', hoursAgo: 120, score: 12, body: 'One night in Sam or Khuri is enough. Pick a camp that does the jeep + camel combo, avoid the loud DJ ones.' },
      { id: 'mock-rajasthan-2', author: 'Yash Agarwal', hoursAgo: 110, score: 4, body: 'Jodhpur–Jaisalmer Express overnight saves a hotel night. Book 3AC early in January.' },
    ],
  },
];

export const countComments = (comments: MockComment[]): number => comments.reduce((n, c) => n + 1 + (c.replies?.length ?? 0), 0);

export const timeAgo = (hours: number): string => (hours < 1 ? 'just now' : hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`);

export const findMockDiscussion = (id: string | undefined) => MOCK_DISCUSSIONS.find((d) => d.id === id);
