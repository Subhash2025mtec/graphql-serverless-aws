import { buildSchema } from 'graphql';

export const typeDefs = /* GraphQL */ `
  type Item {
    id: ID!
    name: String!
    description: String
    createdAt: String!
  }

  type Stats {
    totalItems: Int!
    "Hostname of the Fargate task that answered - shows ECS load spreading"
    servedBy: String!
  }

  type Health {
    status: String!
    lambda: String!
    region: String!
    database: String!
    graphqlServer: String!
  }

  type Query {
    "Lambda -> RDS + Lambda -> private Fargate server connectivity check"
    health: Health!
    "Read directly from RDS by the Lambda function"
    items(limit: Int = 20): [Item!]!
    item(id: ID!): Item
    "Answered by the private GraphQL server on ECS Fargate"
    stats: Stats!
  }

  type Mutation {
    "Forwarded to the private Fargate server (which writes to RDS), then published to subscribers"
    createItem(name: String!, description: String): Item!
    deleteItem(id: ID!): Boolean!
  }

  type Subscription {
    itemCreated: Item!
    itemDeleted: ID!
  }
`;

export const schema = buildSchema(typeDefs);

export type Topic = 'itemCreated' | 'itemDeleted';
export const TOPICS: readonly Topic[] = ['itemCreated', 'itemDeleted'];
