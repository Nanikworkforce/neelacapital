# Neela Guest Experience App

A digital concierge app for Airbnb properties, designed for iPad kiosk mode to enhance guest experience.

## 🏠 Features

### Guest Dashboard
- Property information and reservation details
- WiFi credentials display
- House rules and guidelines
- Guest assistance request system

### Local Guide
- Dining recommendations with ratings and delivery info
- Local attractions and entertainment
- Fitness and wellness locations
- Grocery stores and essentials
- Transportation options

### Admin Panel (Coming Soon)
- Content management system
- Guest issue tracking
- Property-specific customization

## 🚀 Quick Start

### Prerequisites
- Node.js 18+
- A Supabase account (free tier works great)

### Installation

1. **Clone the repository**
   ```bash
   git clone https://github.com/TonAldo48/neelaguest.git
   cd neelaguest
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Set up Supabase**
   Follow the detailed guide in [SUPABASE_SETUP.md](./SUPABASE_SETUP.md)

4. **Configure environment variables**
   ```bash
   cp .env.example .env.local
   # Edit .env.local with your Supabase credentials
   ```

5. **Run the development server**
   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000) in your browser.

## 🛠 Technology Stack

- **Frontend**: Next.js 14 with App Router
- **UI Framework**: shadcn/ui + Tailwind CSS
- **Backend**: Supabase (PostgreSQL + Auth + Storage)
- **TypeScript**: Full type safety
- **Target Platform**: iPad (Kiosk Mode)

## 📱 iPad Deployment

For production deployment on iPad:
1. Deploy to Vercel or your preferred hosting platform
2. Configure iPad in Guided Access mode
3. Set the app URL as the default homepage
4. Enable kiosk mode restrictions

## 🗂 Project Structure

```
neelaguest/
├── src/
│   ├── app/                 # Next.js App Router
│   │   ├── dashboard/       # Guest dashboard
│   │   └── api/            # API routes
│   ├── components/         # React components
│   │   ├── ui/             # shadcn/ui components
│   │   └── ...             # Custom components
│   ├── lib/                # Utility functions
│   │   └── supabase.ts     # Supabase client config
│   └── types/              # TypeScript definitions
├── supabase/               # Database schema & migrations
├── public/                 # Static assets
└── docs/                   # Documentation
```

## 🔧 Development

### Available Scripts

- `npm run dev` - Start development server
- `npm run build` - Build for production
- `npm run start` - Start production server
- `npm run lint` - Run ESLint
- `npm run db:generate-types` - Generate TypeScript types from Supabase

### Database Management

All database operations are handled through Supabase:
- **Schema**: See `supabase/migrations/`
- **Seed Data**: See `supabase/seed.sql`
- **Types**: Auto-generated in `src/types/database.types.ts`

## 📋 Development Roadmap

- [x] Basic dashboard with property info
- [x] WiFi credentials and house rules display
- [x] Guest assistance request form
- [x] Supabase integration setup
- [ ] Local guide sections implementation
- [ ] Checkout checklist component
- [ ] Admin panel for content management
- [ ] Real-time updates for guest requests
- [ ] iPad kiosk mode optimization

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests if applicable
5. Submit a pull request

## 📄 License

This project is licensed under the ISC License.

## 🔗 Links

- [Live Demo](https://neelaguest.vercel.app) (Coming Soon)
- [Supabase Setup Guide](./SUPABASE_SETUP.md)
- [Technical Requirements](./TECHNICAL_REQUIREMENTS.md)
- [Statement of Work](./SOW.txt)
