import { boolean, capsule, endpoint, mutation, query, string, table, text } from "lakebed/server";
import { cleanTodoText } from "../shared/todo";

export default capsule({
  name: "shorto",

  schema: {
    todos: table({
      text: string(),
      done: boolean().default(false),
      ownerId: string()
    }).index("by_owner", ["ownerId"])
  },

  queries: {
    todos: query(async (ctx) =>
      ctx.db.todos
        .withIndex("by_owner", (q) => q.eq("ownerId", ctx.auth.userId))
        .order("desc")
        .collect()
    )
  },

  mutations: {
    addTodo: mutation(async (ctx, text: string) => {
      const cleanText = cleanTodoText(text);
      if (!cleanText) {
        return;
      }

      await ctx.db.todos.insert({ text: cleanText, ownerId: ctx.auth.userId });
    })
  },

  endpoints: {
    status: endpoint({ method: "GET", path: "/api/status" }, () => text("ok"))
  }
});
