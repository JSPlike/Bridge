FROM node:22-slim
WORKDIR /app
COPY . .
RUN mkdir -p /app/data && chown node:node /app/data
USER node
ENV PORT=4000 DB_PATH=/app/data/jiin.db
VOLUME /app/data
EXPOSE 4000
CMD ["npm", "start"]
