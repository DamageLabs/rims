import dotenv from 'dotenv';
dotenv.config();

async function main() {
  // Imported after dotenv so the database path and CORS origin are set.
  const { seedDatabase } = await import('./db/seed');
  const { createApp } = await import('./app');

  // Seed database on startup
  seedDatabase();

  const app = createApp();
  const PORT = process.env.PORT || 3001;

  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}

main();
