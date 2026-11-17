# JOURNEY AI ENGINE — DEPLOYMENT GUIDE

## 1. Prerequisites
- Docker Engine 24+ & Docker Compose v2+
- Node.js 22+ (for local host execution)
- Groq API Key (`GROQ_API_KEY`)

## 2. Environment Variables (.env)
Create `.env` at root:
```bash
NODE_ENV=production
PORT=3000
HOST=0.0.0.0
CORS_ORIGINS=*
JWT_SECRET=journey_prod_secure_secret_min_32_chars_123456
GROQ_API_KEY=gsk_your_groq_api_key_here
MONGODB_URI=mongodb://mongodb:27017
MONGODB_DATABASE=journey
REDIS_URL=redis://redis:6379
```

## 3. Production Deployment with Docker Compose
```bash
# Build and launch all 4 services (Mongo, Redis, Fastify Backend, React Frontend NGINX)
docker compose up --build -d

# Check service status
docker compose ps

# View backend logs
docker compose logs -f backend

# Stop services
docker compose down
```

## 4. Health Checks
- Fastify Backend: `curl http://localhost:3000/health` &rarr; `{"status":"ok"}`
- 13 Agents Health: `curl http://localhost:3000/api/v1/agents/health`
- React Web UI: `http://localhost:80`

