// A category of the reviewer household's own, which the category flow opens to edit. Saved
// through the API on each fresh copy of the seed; a repeated sign-in finds it there.
export async function keepCategory(categoryKey, { read, write }) {
  const own = async () => {
    const { categories } = await read('/v1/category')
    return categories?.filter((category) => category.isSystemCategory === false) ?? []
  }
  if (!(await own()).length)
    await write('POST', '/v1/category', { name: 'Pet care', color: '#FECDD3', icon: 'heart-pulse' })
  const saved = await own()
  if (saved.length !== 1 || saved[0].categoryKey !== categoryKey || saved[0].name !== 'Pet care')
    throw Error("Expected the owner's own category at key " + categoryKey)
}
